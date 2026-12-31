//! Notifications under the name of the application, so that a click on one leads back into it. What they are about is a text of the page,
//! which gets it back with the click.

use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// What was clicked before there was a page to tell.
#[derive(Default)]
pub struct Clicked(Mutex<Option<String>>);

/// Fails where the system has no way for it, and the page finds another. False: the user does not want any.
#[tauri::command(async)]
pub fn notify(title: String, text: String, sound: Option<String>, about: String) -> Result<bool, String> {
    show(&title, &text, sound.as_deref(), &about)
}

/// The page is there now, or may be: it hears of a click as an event, and finds it under this name if it listens only later.
pub fn tell(app: &AppHandle) {
    let Some(window) = app.get_webview_window(crate::WINDOW) else { return };
    if !window.url().is_ok_and(|url| crate::program::is_own(app, &url)) {
        return;
    }
    let Some(about) = app.state::<Clicked>().0.lock().unwrap().take() else { return };
    let said = serde_json::to_string(&about).unwrap_or("null".into());
    let _ = window.eval(format!("window.vibenessClicked = {said}; dispatchEvent(new Event('vibeness:clicked'));"));
}

#[cfg(target_os = "macos")]
pub use mac::{follow, show};

#[cfg(target_os = "macos")]
mod mac {
    use super::Clicked;
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread, DefinedClass};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions,
        UNNotificationRequest, UNNotificationResponse, UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };
    use std::ptr::NonNull;
    use std::sync::mpsc::channel;
    use std::time::Duration;
    use tauri::{AppHandle, Manager};

    /// The first time, the system asks the user. As long as there is no answer, it is shown in the other way.
    const ANSWERS_WITHIN: Duration = Duration::from_secs(20);

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "VibenessNotifications"]
        #[ivars = AppHandle]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// Also while the window is in front: the page tells only of what the user does not look at.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(&self, _: &UNUserNotificationCenter, _: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
                done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(&self, _: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
                let about = response.notification().request().identifier().to_string();
                let app = self.ivars().clone();
                let to_tell = app.clone();
                let _ = app.run_on_main_thread(move || {
                    *to_tell.state::<Clicked>().0.lock().unwrap() = Some(about);
                    if let Some(window) = to_tell.get_webview_window(crate::WINDOW) {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    super::tell(&to_tell);
                });
                done.call(());
            }
        }
    );

    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        // Outside of a bundle, asking for it ends the process.
        NSBundle::mainBundle().bundleIdentifier()?;
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    /// Before the application has started: a click may be what has started it.
    pub fn follow(app: &AppHandle) {
        let Some(center) = center() else { return };
        let delegate = Delegate::alloc().set_ivars(app.clone());
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center holds it only weakly, and it is there for as long as the application.
        std::mem::forget(delegate);
    }

    fn status(center: &UNUserNotificationCenter) -> Option<UNAuthorizationStatus> {
        let (say, hear) = channel();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            let _ = say.send(unsafe { settings.as_ref() }.authorizationStatus());
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
        hear.recv_timeout(Duration::from_secs(5)).ok()
    }

    pub fn show(title: &str, text: &str, sound: Option<&str>, about: &str) -> Result<bool, String> {
        let center = center().ok_or("This is no application")?;
        if status(&center) == Some(UNAuthorizationStatus::Denied) {
            return Ok(false);
        }
        let (say, hear) = channel();
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            let error = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
            let _ = say.send((granted.as_bool(), error));
        });
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &block);
        match hear.recv_timeout(ANSWERS_WITHIN) {
            Ok((true, _)) => {}
            // It is now that the user has said no, or the system does not let this application have any.
            Ok((false, error)) if status(&center) != Some(UNAuthorizationStatus::Denied) => return Err(error.unwrap_or("Not allowed".into())),
            Ok(_) => return Ok(false),
            Err(_) => return Err("Nobody has answered yet".into()),
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(text));
        if let Some(name) = sound {
            content.setSound(Some(&UNNotificationSound::soundNamed(&NSString::from_str(name))));
        }
        // A later one about the same takes the place of the one before.
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(about), &content, None);
        let (say, hear) = channel();
        let block = RcBlock::new(move |error: *mut NSError| {
            let _ = say.send(unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()));
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
        match hear.recv_timeout(Duration::from_secs(5)) {
            Ok(Some(error)) => Err(error),
            _ => Ok(true),
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn follow(_app: &AppHandle) {}

#[cfg(not(target_os = "macos"))]
pub fn show(_title: &str, _text: &str, _sound: Option<&str>, _about: &str) -> Result<bool, String> {
    Err("Only on a Mac".into())
}
