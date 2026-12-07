import { useEffect, useRef, useState } from "react";

import { Loader, SquarePen, Trash2 } from "lucide-react";

import { userEndpoints } from "../services/user.service";

import useApi from "../hooks/useApi";

import { useAuth } from "../context/auth/useAuth";
import { useNotify } from "../context/notification/useNotify";

import defaultProfileImage from "../assets/profile.png";

const acceptedTypes = ["image/jpeg", "image/png", "image/webp"];

const actionStyle =
  "p-2 rounded-full bg-black/60 cursor-pointer focus-visible:outline-white disabled:opacity-50";

const UploadUserImage = () => {
  const { notify } = useNotify();
  const { user, updateUser } = useAuth();
  const { loading, callApi } = useApi();

  const [actionsOpen, setActionsOpen] = useState(false);
  const [preview, setPreview] = useState(null);

  const inputRef = useRef(null);
  const photoRef = useRef(null);
  const previewRef = useRef(null);

  const busy = loading.uploading || loading.deleting;

  useEffect(() => {
    const closeOutside = (event) => {
      if (!photoRef.current?.contains(event.target)) setActionsOpen(false);
    };

    document.addEventListener("pointerdown", closeOutside);

    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      previewRef.current = null;
    },
    [],
  );

  const savePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file || busy) return;
    if (!acceptedTypes.includes(file.type) || file.size > 2 * 1024 * 1024) {
      notify.msgError("Choose a JPG, PNG or WebP image up to 2 MiB");
      return;
    }

    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = URL.createObjectURL(file);
    setPreview(previewRef.current);
    const data = new FormData();
    data.append("image", file);

    await callApi("uploading", () => userEndpoints.updateUserImage(data), {
      onSuccess: (res) => {
        updateUser(user.id, { image: res.data });
        notify.msgSuccess(res.message || "Profile photo saved");
      },
      onError: (error) =>
        notify.msgError(error?.message || "Unable to save the profile photo"),
      atLast: () => {
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
        previewRef.current = null;
        setPreview(null);
      },
    });
  };

  const deletePhoto = () => {
    if (busy || !user.image) return;

    callApi("deleting", userEndpoints.deleteUserImage, {
      onSuccess: (res) => {
        updateUser(user.id, { image: null });
        notify.msgSuccess(res.message || "Profile photo removed");
      },
      onError: (error) =>
        notify.msgError(error?.message || "Unable to remove the profile photo"),
    });
  };

  return (
    <div
      ref={photoRef}
      className="relative group w-fit"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setActionsOpen(false);
          photoRef.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        type="button"
        aria-label="Profile photo options"
        aria-expanded={actionsOpen}
        disabled={busy}
        className="block rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-[#7851A9]"
        onClick={() => setActionsOpen((open) => !open)}
      >
        <img
          src={preview || user.image?.url || defaultProfileImage}
          alt=""
          className="size-36 rounded-full object-cover border border-gray-300"
        />
      </button>

      <div
        className={`absolute inset-0 rounded-full flex items-center justify-center gap-2 bg-black/40 pointer-events-none transition-opacity
          ${busy || actionsOpen ? "opacity-100" : "opacity-0 focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"}`}
      >
        {busy ? (
          <div role="status" aria-label="Updating profile photo">
            <Loader size={20} className="text-white animate-spin" />
          </div>
        ) : (
          <div
            className={`flex gap-2 ${actionsOpen ? "pointer-events-auto" : "focus-within:pointer-events-auto [@media(hover:hover)]:group-hover:pointer-events-auto"}`}
          >
            <button
              type="button"
              aria-label="Upload profile photo"
              className={`${actionStyle} text-green-300`}
              onClick={() => inputRef.current?.click()}
            >
              <SquarePen size={19} />
            </button>

            {user.image && (
              <button
                type="button"
                aria-label="Remove profile photo"
                className={`${actionStyle} text-red-300`}
                onClick={deletePhoto}
              >
                <Trash2 size={19} />
              </button>
            )}
          </div>
        )}
      </div>

      <input
        type="file"
        aria-label="Choose profile photo"
        accept={acceptedTypes.join(",")}
        ref={inputRef}
        className="hidden"
        disabled={busy}
        onChange={savePhoto}
      />
    </div>
  );
};

export default UploadUserImage;
